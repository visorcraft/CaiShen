// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { SettingsPage } from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { CURATED_TIME_ZONES } from "@/i18n/format";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookStatusDto, CurrencyDto, DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  density: "normal",
  high_contrast: false,
  reduced_motion: false,
  language: "en",
  recent_books: [],
  register_layouts: {},
  view_mode: "boxes",
};

function makeBookStatus(overrides: Partial<BookStatusDto> = {}): BookStatusDto {
  return {
    unlocked: true,
    path: "/tmp/qa-verify-book",
    time_zone: "UTC",
    idle_minutes: 5,
    reporting_currency: "USD",
    reporting_scale: 2,
    fresh_days: 14,
    aging_days: 30,
    include_entities: true,
    today: "2026-11-26",
    mode: "embedded",
    ...overrides,
  };
}

function renderAppearance(options: {
  unlocked?: boolean;
  settings?: DeviceSettingsDto;
  bookStatus?: BookStatusDto;
  reportingCurrency?: string;
  currencies?: CurrencyDto[];
}) {
  const backend = createMockBackend({ unlocked: options.unlocked ?? true, today: "2026-11-26" });
  return render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <SettingsPage
          client={backend.client}
          settings={options.settings ?? BASE_SETTINGS}
          onUpdateSettings={vi.fn()}
          unlocked={options.unlocked ?? true}
          initialBlade="appearance"
          onBack={vi.fn()}
          bookStatus={options.bookStatus}
          reportingCurrency={options.reportingCurrency}
          currencies={options.currencies}
        />
      </ToastProvider>
    </I18nProvider>,
  );
}

async function openAppearanceSettings(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "Needs review" });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const settingsPage = await screen.findByTestId("settings-page");
  return within(settingsPage).getByTestId("settings-panel-appearance");
}

describe("Settings Appearance Live Density Preview", () => {
  it("renders a 3-row synthetic preview table matching the current density and updates live on selection", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const appearancePanel = await openAppearanceSettings(user);

    expect(within(appearancePanel).getByRole("group", { name: "Row density" })).toBeInTheDocument();

    const previewCard = within(appearancePanel).getByTestId("settings-density-preview");
    const previewPill = within(previewCard).getByTestId("settings-density-preview-pill");
    const previewTable = within(previewCard).getByRole("table", {
      name: "Live row density preview",
    });
    const previewRows = within(previewCard).getAllByTestId("density-preview-row");

    expect(previewRows).toHaveLength(3);
    expect(within(previewCard).getByText("Sample Checking")).toBeInTheDocument();
    expect(within(previewCard).getByText("Sample Savings")).toBeInTheDocument();
    expect(within(previewCard).getByText("Sample Credit Card")).toBeInTheDocument();
    expect(within(previewCard).getByTestId("density-preview-amount-checking")).toHaveTextContent(
      "$4,250.00",
    );
    expect(within(previewCard).getByTestId("density-preview-amount-savings")).toHaveTextContent(
      "$18,500.00",
    );
    expect(within(previewCard).getByTestId("density-preview-amount-card")).toHaveTextContent(
      "$640.00",
    );

    // Default density in mock backend is "normal"
    expect(previewCard).toHaveAttribute("data-density-preview", "normal");
    expect(previewTable).toHaveAttribute("data-density-preview", "normal");
    expect(previewPill).toHaveTextContent("Normal · Balanced (44px)");
    expect(document.documentElement.dataset.density).toBe("normal");

    // Click Compact segmented option
    const compactBtn = within(appearancePanel).getByTestId("settings-density-option-compact");
    await user.click(compactBtn);

    expect(compactBtn).toHaveAttribute("aria-pressed", "true");
    expect(previewCard).toHaveAttribute("data-density-preview", "compact");
    expect(previewTable).toHaveAttribute("data-density-preview", "compact");
    expect(previewPill).toHaveTextContent("Compact · Tight rows (30px)");
    expect(document.documentElement.dataset.density).toBe("compact");

    // Click Spacious segmented option
    const spaciousBtn = within(appearancePanel).getByTestId("settings-density-option-spacious");
    await user.click(spaciousBtn);

    expect(spaciousBtn).toHaveAttribute("aria-pressed", "true");
    expect(compactBtn).toHaveAttribute("aria-pressed", "false");
    expect(previewCard).toHaveAttribute("data-density-preview", "spacious");
    expect(previewTable).toHaveAttribute("data-density-preview", "spacious");
    expect(previewPill).toHaveTextContent("Spacious · Extra breathing room (60px)");
    expect(document.documentElement.dataset.density).toBe("spacious");

    // Switch back to Normal via the select element as well
    const densitySelect = within(appearancePanel).getByRole("combobox", { name: "Row density" });
    await user.selectOptions(densitySelect, "normal");

    expect(previewCard).toHaveAttribute("data-density-preview", "normal");
    expect(previewTable).toHaveAttribute("data-density-preview", "normal");
    expect(previewPill).toHaveTextContent("Normal · Balanced (44px)");
    expect(document.documentElement.dataset.density).toBe("normal");
  });

  it("respects the mask amounts setting on the synthetic preview balances", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);
    const appearancePanel = await openAppearanceSettings(user);

    const checkingAmount = within(appearancePanel).getByTestId("density-preview-amount-checking");
    expect(checkingAmount).not.toHaveClass("amount-masked");

    const maskCheckbox = within(appearancePanel).getByTestId("settings-mask-amounts");
    await user.click(maskCheckbox);

    expect(checkingAmount).toHaveClass("amount-masked");
  });

  it("formats the density sample in the book reporting currency and scale", async () => {
    renderAppearance({
      unlocked: true,
      bookStatus: makeBookStatus({
        reporting_currency: "JPY",
        reporting_scale: 2,
      }),
      currencies: [{ code: "JPY", scale: 0 }],
    });

    const appearancePanel = await screen.findByTestId("settings-panel-appearance");
    expect(within(appearancePanel).getByTestId("density-preview-amount-checking")).toHaveTextContent(
      "¥4,250",
    );
    expect(within(appearancePanel).getByTestId("density-preview-amount-savings")).toHaveTextContent(
      "¥18,500",
    );
    expect(within(appearancePanel).getByTestId("density-preview-amount-card")).toHaveTextContent(
      "¥640",
    );
    expect(within(appearancePanel).getByTestId("density-preview-amount-checking")).not.toHaveTextContent(
      "¥4,250.00",
    );
  });

  it("formats THB density samples with scale 2 from the currency list", async () => {
    renderAppearance({
      unlocked: true,
      bookStatus: makeBookStatus({
        reporting_currency: "THB",
        reporting_scale: 0,
      }),
      currencies: [{ code: "THB", scale: 2 }],
    });

    const appearancePanel = await screen.findByTestId("settings-panel-appearance");
    expect(within(appearancePanel).getByTestId("density-preview-amount-checking").textContent).toMatch(
      /THB\s4,250\.00/,
    );
    expect(within(appearancePanel).getByTestId("density-preview-amount-savings").textContent).toMatch(
      /THB\s18,500\.00/,
    );
    expect(within(appearancePanel).getByTestId("density-preview-amount-card").textContent).toMatch(
      /THB\s640\.00/,
    );
  });

  it("falls back to USD while locked and keeps masked preview text", async () => {
    renderAppearance({
      unlocked: false,
      settings: { ...BASE_SETTINGS, mask_amounts: true },
      bookStatus: makeBookStatus({
        reporting_currency: "JPY",
        reporting_scale: 0,
      }),
      currencies: [{ code: "JPY", scale: 0 }],
    });

    const appearancePanel = await screen.findByTestId("settings-panel-appearance");
    const checking = within(appearancePanel).getByTestId("density-preview-amount-checking");
    const savings = within(appearancePanel).getByTestId("density-preview-amount-savings");
    const card = within(appearancePanel).getByTestId("density-preview-amount-card");

    expect(checking).toHaveTextContent("••••");
    expect(savings).toHaveTextContent("••••");
    expect(card).toHaveTextContent("••••");
    expect(checking).toHaveClass("amount-masked");
    expect(savings).toHaveClass("amount-masked");
    expect(card).toHaveClass("amount-masked");
    fireEvent.mouseEnter(checking);
    expect(checking).toHaveTextContent("$4,250.00");
    fireEvent.mouseEnter(savings);
    expect(savings).toHaveTextContent("$18,500.00");
    fireEvent.mouseEnter(card);
    expect(card).toHaveTextContent("$640.00");
  });

  it("lists runtime time zones and keeps a stored IANA alias", async () => {
    const runtimeZone = Intl.supportedValuesOf("timeZone").find(
      (zone) => !CURATED_TIME_ZONES.includes(zone),
    );
    expect(runtimeZone).toBeTruthy();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={createMockBackend({ unlocked: true, today: "2026-11-26" }).client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="ledger-security"
            onBack={vi.fn()}
            bookStatus={makeBookStatus({ time_zone: "US/Eastern" })}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const select = (await screen.findByTestId("settings-book-timezone")) as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value);
    expect(select).toHaveValue("US/Eastern");
    expect(values).toContain("US/Eastern");
    expect(values).toContain("UTC");
    expect(values).toContain("Asia/Bangkok");
    expect(values).toContain(runtimeZone);
  });

  it("falls back to curated time zones when runtime enumeration is unavailable", async () => {
    const intlWithSupport = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    const original = intlWithSupport.supportedValuesOf;
    const runtimeOnly = original?.("timeZone").find((zone) => !CURATED_TIME_ZONES.includes(zone));

    Object.defineProperty(Intl, "supportedValuesOf", {
      configurable: true,
      value: () => {
        throw new Error("unsupported");
      },
    });

    try {
      render(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <SettingsPage
              client={createMockBackend({ unlocked: true, today: "2026-11-26" }).client}
              settings={BASE_SETTINGS}
              onUpdateSettings={vi.fn()}
              unlocked={true}
              initialBlade="ledger-security"
              onBack={vi.fn()}
              bookStatus={makeBookStatus({ time_zone: "US/Eastern" })}
            />
          </ToastProvider>
        </I18nProvider>,
      );

      const select = (await screen.findByTestId("settings-book-timezone")) as HTMLSelectElement;
      const values = Array.from(select.options).map((option) => option.value);
      expect(values).toContain("US/Eastern");
      expect(values).toContain("UTC");
      expect(values).toContain("Asia/Tokyo");
      if (runtimeOnly) {
        expect(values).not.toContain(runtimeOnly);
      }
    } finally {
      Object.defineProperty(Intl, "supportedValuesOf", {
        configurable: true,
        value: original,
      });
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
